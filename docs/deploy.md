# Run your own site

- [Try it on your own computer](#try-it-on-your-own-computer): three minutes, no domain, no key
- [Put it on the internet](#put-it-on-the-internet)
- [Behind a reverse proxy you already have](#behind-a-reverse-proxy-you-already-have)
- [When a provider refuses your server's country](#when-a-provider-refuses-your-servers-country)
- [Settings](#settings)
- [The site's data](#the-sites-data): backup, restore, upgrade, going back
- [Security](#security)
- [How much it can take](#how-much-it-can-take)
- [When something is wrong](#when-something-is-wrong)

All commands are run in the project's folder.

## Try it on your own computer

You need Node 22 or later.

```sh
npm ci
DEMO=1 npm start
```

Open <http://localhost:4747>, type `rain` and press Enter. A demo cook answers. It has a few canned dishes, uses no network and costs nothing.

Or with Docker instead of Node:

```sh
docker build -t too-many-cooks .
docker run --rm --init -e DEMO=1 -p 127.0.0.1:4747:4747 too-many-cooks
```

Ctrl-C stops it. In this Docker version, what people made is gone after that.

If the page opens but stays empty, your browser does not resolve `*.localhost` to your own computer. Try Chrome or Firefox.

## Put it on the internet

Three containers run on one machine:

| Container | What it does | What it can reach |
| --- | --- | --- |
| `caddy` | HTTPS, certificates, limits for each address | The internet |
| `app` | The site | Only the other two containers |
| `egress` | The way out for `app`, which carries the tunnels between the players' browsers and the model providers | Opens connections to the model providers and refuses all others |

### What you need

- **A Linux machine** with a public IPv4 address, 2 GB of memory and 2 CPU cores. Ports 80 and 443 must be free and open to the internet.
- **Docker Engine 28.0 or later** with the Compose plugin. Older versions cannot separate `app` from the machine it runs on. Check with `docker version` and `docker compose version`.
- **Two domains.** They must be two different registered domains, such as `example.com` and `stage-example.net`. Two names under one domain are not enough.
  - One is for the page. A name below it is fine, such as `cooks.example.com`.
  - The other is for the stage, where the crowd's code runs. Serve nothing else on it, now or later.
- **DNS for the stage's domain at a provider that Caddy can work with.** The stage needs a wildcard certificate, and the certificate authority gives one only to whoever can change the domain's DNS. The project is set up for Cloudflare. For others, see [Another DNS provider](#another-dns-provider). The page's domain can be anywhere.

**Why two domains?** Everyone who visits runs code that strangers had a model write. On a domain of its own, that code cannot get at the page's storage, where the players' API keys are. A browser can also run it in a process of its own, so a script that hangs does not hang the page.

### 1. Point the domains at the machine

Create two DNS records with your machine's IPv4 address:

| Type | Name | For example |
| --- | --- | --- |
| A | the page | `cooks.example.com` |
| A | everything below the stage's domain | `*.stage-example.net` |

- With Cloudflare, set both to **DNS only** (the gray cloud). Otherwise every visitor arrives with Cloudflare's address, and the limits for each address hit everyone together.
- Create no AAAA records. Docker may pass on IPv6 visitors under one shared address, with the same result.

Check, with your own names. Both must print your machine's address:

```sh
dig +short cooks.example.com
dig +short s1.stage-example.net
```

### 2. Make a DNS token

At Cloudflare: My Profile, API Tokens, Create Token, template "Edit zone DNS". Under "Zone Resources" choose the stage's domain and nothing else. Keep the page open for step 4.

### 3. Get the project and fill in the settings

Clone this repository on the machine and go into its folder. Then:

```sh
cp .env.example .env
```

Open `.env` in an editor and set `SHELL_DOMAIN`, `STAGE_DOMAIN` and `ACME_EMAIL`. Leave `DEMO=1` in for the first start.

### 4. Make the two secrets

```sh
mkdir -m 700 secrets
openssl rand -hex 32 > secrets/admin_key
```

Put the DNS token in the file `secrets/dns_token` with an editor, as its only line. Then:

```sh
chmod 444 secrets/admin_key secrets/dns_token
```

The files can be read by all because the containers run as other users. The folder is what keeps everyone else on the machine out.

### 5. Start

```sh
docker compose build
docker compose up -d
```

The first build takes a few minutes.

### 6. Check

```sh
docker compose ps
```

All three must be `Up`, and `app` must be `healthy`.

```sh
docker compose logs app
```

Must show your page's address and `(demo cook)`.

```sh
curl -I https://cooks.example.com
curl -I https://s1.stage-example.net/stage
```

Both must answer `200`. The certificates can take a minute or two after the first start. If they do not come, see [When something is wrong](#when-something-is-wrong).

Now open the page in a browser and send `rain`. It must start to rain.

### 7. Let the real models in

The demo needs no key, so it is not for the public: anyone can fill the site with it. Delete the line `DEMO=1` from `.env`, then:

```sh
docker compose up -d
docker compose logs --tail 1 app
```

The last line must now say `(players bring their own keys)`. Open the page, choose a model and paste a key. If the page says the key was checked and saved, the way out works too.

What was made with the demo is still there. To start empty instead, see [Start over](#start-over).

### Another DNS provider

1. Find yours in the [list of modules](https://github.com/caddy-dns). The module's page says what it is called and what it needs.
2. In `deploy/caddy.Dockerfile`, change `DNS_MODULE`, for example to `github.com/caddy-dns/digitalocean`.
3. In `deploy/Caddyfile`, change the line `dns cloudflare {file./run/secrets/dns_token}` to what the module's page says. `{file./run/secrets/dns_token}` stands for the token in your file.
4. If it needs more than one secret, add the others in `compose.yaml` in the same way as `dns_token`, in both places.
5. `docker compose build caddy`, then `docker compose up -d`.

Only Cloudflare's module has been built with this project.

## Behind a reverse proxy you already have

For a machine where something else, such as a Caddy or nginx of your own, already has ports 80 and 443. Your proxy does HTTPS and hands both domains to this project's own Caddy, which listens on `127.0.0.1` only, speaks plain HTTP and keeps the limits for each address. Everything else is as above.

1. **DNS:** as in [step 1](#1-point-the-domains-at-the-machine). You need no `secrets/dns_token`.
2. **Settings:** `cp deploy/behind-a-proxy/env.example .env` and fill it in. Its line `COMPOSE_FILE` makes every `docker compose` command on this page use both files. For `OUTSIDE_SUBNET`, take a private range that `ip route` does not show.
3. **Admin key:** as in [step 4](#4-make-the-two-secrets), without the DNS token.
4. **Certificates:** the page's is an ordinary one, which your proxy may get by itself. The stage's is a wildcard certificate, so it needs proof through DNS: a DNS module in your proxy, or a tool such as [acme.sh](https://github.com/acmesh-official/acme.sh). If your proxy is Caddy and only the certificate's file has changed, `caddy reload` does nothing without `--force`.
5. **Start:** `docker compose build`, then `docker compose up -d`.
6. **Your proxy:** send both domains to `127.0.0.1` and your `LOCAL_PORT`. `deploy/behind-a-proxy/site.caddy` is an example for Caddy.
7. **Check:** steps [6](#6-check) and [7](#7-let-the-real-models-in) above.

Four things your proxy must do:

- **Say who the visitor is.** It must set `X-Forwarded-For` to the visitor's address and throw away what the visitor sent under that name. Caddy does this by itself. For nginx it is `proxy_set_header X-Forwarded-For $remote_addr;`. Otherwise the limits hit everyone together, or anyone can get around them.
- **Keep the name.** The `Host` header must arrive as the visitor sent it. nginx needs `proxy_set_header Host $host;`.
- **Pass on `/events` at once, without a buffer.** The server says `beat` there every 10 seconds, and a page that hears nothing for 30 seconds connects again, or later if the server has said that a big message is coming. With a buffer, the news comes late or not at all, and pages connect again and again. Caddy passes it on at once; leave out `flush_interval -1`, because with it people who have left can still be counted as here. nginx needs `proxy_buffering off;` and a long `proxy_read_timeout`.
- **Pass on WebSockets.** The players' browsers reach the model providers through `/wire/`, so without them no prompt works, and no key can be checked. Caddy does this by itself. nginx needs `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;` and `proxy_set_header Connection "upgrade";` there, and a `proxy_read_timeout` of more than 30 seconds.

**Keep `me` and `ticket` out of your proxy's log.** Both are part of addresses: `?me=` is a visitor's private id, and whoever has it can act as that visitor. `?ticket=` opens one tunnel to a provider.

- **Caddy** writes the address down whenever somebody leaves, even without an access log. Put what is in `deploy/private-log.caddy` among your Caddy's global options; it does not work inside a site.
- **nginx** writes the whole address into its access log by default. Use a `log_format` with `$uri` in place of `$request` and without `$http_referer`, or `access_log off;`, for both domains. Its error log holds whole addresses too, so let nobody else read it.

Only Caddy has been tried as the proxy in front.

## When a provider refuses your server's country

Google answers `User location is not supported for the API use` to a server in some places, whoever's key it is. If you have another Linux machine in a country that Google serves, what is for Gemini can leave from there. Everything else stays as it is, and without this section nothing changes.

`egress` hands the connections for Gemini to one more container, `tunnel`, which holds an ssh connection to the other machine. That machine opens the connection to Google. It installs nothing and opens no new port. What passes through it is encrypted: TLS is between the player's browser and Google, so neither that machine nor yours can read the key or the question there. If the tunnel is down, Gemini fails with an error and is never reached directly; other providers go on.

**On the other machine**, as root. It needs OpenSSH 8.2 or later, and `/etc/ssh/sshd_config` must include `sshd_config.d/*.conf`, as on Debian and Ubuntu.

1. A user that cannot log in: `useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin cooks-tunnel`
2. Copy `deploy/through-ssh/sshd.conf` to `/etc/ssh/sshd_config.d/cooks-tunnel.conf`. It lets this user open connections to Gemini and do nothing else.
3. Print the machine's host key, for the site's `tunnel_known_hosts`: `cut -d ' ' -f 1,2 /etc/ssh/ssh_host_ed25519_key.pub`

**On the site's machine**, in the project's folder:

```sh
ssh-keygen -t ed25519 -N '' -C cooks-tunnel -f secrets/tunnel_key
```

Write `secrets/tunnel_known_hosts` with an editor: one line, the word `far-machine`, a space, and the host key from step 3. Take the key from the machine itself and not from `ssh-keyscan`, which believes whoever answers. Then:

```sh
chmod 444 secrets/tunnel_key secrets/tunnel_known_hosts
```

**On the other machine** again:

4. Write `/etc/ssh/cooks-tunnel.keys`, one line. Put in the address your site's machine has on the internet, and the content of `secrets/tunnel_key.pub`:

```
from="203.0.113.5",restrict,port-forwarding,permitopen="generativelanguage.googleapis.com:443" ssh-ed25519 AAAA... cooks-tunnel
```

5. `chmod 644 /etc/ssh/cooks-tunnel.keys`, then `sshd -t`. Only if that says nothing: `systemctl reload ssh`. Connections that are open stay open.

**On the site's machine** again: add these lines to `.env`. If there is a `COMPOSE_FILE` already, add the last part to it instead.

```sh
COMPOSE_FILE=compose.yaml:deploy/through-ssh/compose.yaml
TUNNEL_HOST=198.51.100.7
```

`TUNNEL_PORT` and `TUNNEL_USER` are needed only if they are not `22` and `cooks-tunnel`. Then:

```sh
docker compose build tunnel
docker compose up -d
docker compose logs egress tunnel
```

`egress` must say `generativelanguage.googleapis.com:443 through gemini-way:3129`, and `tunnel` must say nothing. Check a Gemini key on the page.

To go back, take the part out of `COMPOSE_FILE`, then `docker compose up -d --remove-orphans`. On the other machine, delete the two files, run `sshd -t` and `systemctl reload ssh`, and then `userdel cooks-tunnel`. Do this also before you go back to a version of the project that has no `deploy/through-ssh`.

## Settings

### In `.env`

| Name | Needed | Meaning |
| --- | --- | --- |
| `SHELL_DOMAIN` | yes | The page's domain, without `https://` |
| `STAGE_DOMAIN` | yes | The stage's domain, without `*.` |
| `ACME_EMAIL` | yes | The certificate authority gets this address |
| `DEMO` | no | `1` lets the demo cook answer. Delete the line for real models; any other value means the same as no line |
| `BURNERS` | no | How many prompts are cooked at once. Without it, 24 |
| `TUNNEL_HOST`, `TUNNEL_PORT`, `TUNNEL_USER` | no | See [When a provider refuses your server's country](#when-a-provider-refuses-your-servers-country) |

After a change: `docker compose up -d`.

### Of the server itself

`compose.yaml` and the `Dockerfile` set these for you. They matter if you run the server without them.

| Name | Default | Set here to | Meaning |
| --- | --- | --- | --- |
| `PORT` | `4747` | `4747` | The port. `0` takes any free one |
| `LISTEN_HOST` | `127.0.0.1` | `0.0.0.0` | The address it listens on. The default lets only the same machine in |
| `SHELL_ORIGIN` | `http://localhost:PORT` | from `SHELL_DOMAIN` | The page's origin. POST requests from any other are refused |
| `STAGE_ORIGIN` | `http://s{n}.localhost:PORT` | from `STAGE_DOMAIN` | The stage's origin. `{n}` must be in the first label |
| `EVENT_LOG` | `data/events.jsonl` | `/data/events.jsonl` | The history. The other files of the site lie beside it |
| `ADMIN_KEY` | | | The secret for `/admin`, at least 32 characters. Without this one and the next, there is no `/admin` |
| `ADMIN_KEY_FILE` | | `/run/secrets/admin_key` | A file with that secret. With both, the server does not start |
| `BURNERS` | `24` | from `.env` | See above |
| `DEMO` | | from `.env` | See above |
| `TRUST_CLIENT_IP` | | `1` | Takes the visitor's address from the header `X-Client-IP`, which `deploy/common.caddy` sets to what Caddy knows. Without it the server would take everyone for one address. Never set it if visitors can reach the server without that Caddy |
| `DEMO_PACE` | `1` | | How long the demo cook takes; smaller is faster |
| `EGRESS` | | `egress:3128` | Where the tunnels of the players' browsers go out. Without it the server connects them to the providers directly. The server makes no requests of its own to a provider |
| `EGRESS_WAYS` | | | For `egress`: another way to a provider, such as `gemini=tunnel:3129`. Without it every provider is reached directly |

### The admin key

Whoever has it can take down anything on the site.

- `openssl rand -hex 32` in step 4 made it. Keep a copy in a password manager.
- It is in a file because an environment variable is easy to see: `docker inspect` prints it, and every process the server starts can inherit it.
- Never commit it. Git ignores the folder `secrets/`.
- To change it, which also ends every login:

```sh
rm -f secrets/admin_key
openssl rand -hex 32 > secrets/admin_key
chmod 444 secrets/admin_key
docker compose up -d --force-recreate app
```

## The site's data

Everything the site knows is in the Docker volume `too-many-cooks_data`:

| File | What is in it |
| --- | --- |
| `events.jsonl` | The history: every change, with its code |
| `events.jsonl.salt` | Turns a visitor's private id into a public one. Without it everyone is a stranger to their own changes |
| `events.jsonl.shared.json` | The data of guestbooks, scoreboards and games |
| `events.jsonl.stickers.jsonl`, `events.jsonl.sticker-uses.json` | The stickers, and how often each was thrown |
| `events.jsonl.reports.jsonl` | What visitors reported |

A file appears when there is something to put in it. Keep all of them private, and always together. API keys are in none of them.

`docker compose down` keeps the volume. **`docker compose down -v` deletes it.**

### Backup

The site stops for a few seconds, so that the files fit together. Pages that are open say that the connection is lost, and connect again by themselves, at most about half a minute after the site is back. Prompts that are not done yet are lost, and their players get the text back to send it again. So choose a quiet hour.

```sh
mkdir -p -m 700 backups
docker compose stop app
docker run --rm --network none --user root -v too-many-cooks_data:/data:ro -v "$PWD/backups:/backup" too-many-cooks sh -c 'cd /data && tar czf /backup/site.tgz events.jsonl*'
docker compose start app
```

Give the file a name with the date, look into it, and copy it to another machine:

```sh
mv backups/site.tgz "backups/site-$(date +%F-%H%M).tgz"
ls -l backups
tar tzf backups/site-2026-12-31-0900.tgz
```

The list must name `events.jsonl` and `events.jsonl.salt`. Also keep copies of `.env` and `secrets/`, apart from the backup.

### Restore

Put the backup at `backups/site.tgz` first.

```sh
docker compose stop app
```

If the site has data now, set it aside. Nothing is deleted. If the folder `old` is there from an earlier time, the command stops; take another name.

```sh
docker run --rm --network none --user root -v too-many-cooks_data:/data too-many-cooks sh -c 'mkdir /data/old && mv /data/events.jsonl* /data/old/'
```

Unpack the backup and start:

```sh
docker run --rm --network none --user root -v too-many-cooks_data:/data -v "$PWD/backups:/backup:ro" too-many-cooks tar xzf /backup/site.tgz -C /data
docker compose start app
```

Then reload the pages that were open. They have seen changes that are not in the backup, and would not take in new ones.

On a new machine, do steps 1 to 5 of the installation first, so that the volume is there.

### Start over

Stop the app, set the data aside as above, and start the app.

### Upgrade

1. Make a backup.
2. Write down the version you have: `git rev-parse HEAD`
3. Then, with the version you want, such as `origin/main`:

```sh
git fetch
git checkout THE-NEW-VERSION
bash deploy/upgrade.sh
```

**Always change `app` and `caddy` together**, as the script does. They belong to one version: the limits for the tunnels and for bringing answers, and what keeps tickets out of the log, are in the image of `caddy`. With a new `app` and an old `caddy` they may be missing.

The script builds the images first and switches after that. If the new version does not build or does not start, it puts the images from before back into service, says so and ends with an error. The folder then still has the new version: `git checkout THE-VERSION-YOU-WROTE-DOWN`.

Pages that were open connect again by themselves and then load themselves again, once. What is being typed stays; what a player had reached in a piece is lost. If the version you come from has no `public/upgrade.js`, its open pages cannot do that yet and have to be reloaded by hand, this one time.

**From a version in which keys passed through the server:**

- A page that is still open may send its key once more before it loads itself again. The server refuses that request and does not use, keep or log the key.
- `NODE_USE_ENV_PROXY` and `HTTPS_PROXY` are not used any more. If you have set them yourself, take them out.
- If you have a proxy of your own in front, it now has to pass on WebSockets and keep tickets out of its log; see [above](#behind-a-reverse-proxy-you-already-have).

Do not put a cache in front of the site that ignores `cache-control: no-store`. It would hand out the old page, which would load itself again and again.

### Go back to the version before

```sh
git checkout THE-VERSION-YOU-WROTE-DOWN
docker compose build
docker compose up -d
```

Here, too, `app` and `caddy` go together. If the old version is one in which keys passed through the server, they do so again: tell your players.

If the old version does not start, because the new one has changed the files, restore the backup you made before the upgrade. What people did since then is lost.

This is so for any version from before pieces could be moved: it stops at the start with `TypeError: Cannot read properties of undefined (reading 'page')` if anyone has moved a piece since the upgrade (`grep -c '"t":"move"' events.jsonl` in the data volume counts them). If there are only themes in the log it does start, but shows each as an empty piece over the whole page that catches the clicks: remove the theme before you go back, or restore the backup.

## Security

**The way out.** `app` has no internet. The tunnels of the players' browsers go through `egress`, which opens connections to `api.deepseek.com` and `generativelanguage.googleapis.com`, port 443, and to nothing else. The list comes from the menu of models in `server/menu.mjs`. If the crowd's server code ever breaks out of its engine, it finds no internal network and no cloud metadata address. It could still talk to those two providers.

**Limits for each address.** The server has [some of its own](../README.md#room-for-everyone) for prompts, stickers, new pages and the size of the history. Caddy tells it each visitor's address in `X-Client-IP` and throws away what a visitor sends under that name. These are in `deploy/common.caddy` and come before them. Beyond them, the answer is 429.

| What | At most |
| --- | --- |
| Prompts, stickers and translations together | 120 a minute |
| Key checks and reports together | 30 a minute |
| Logins at `/admin` | 10 a minute |
| Opening tunnels to the providers, `/wire/`, also for key checks | 240 a minute |
| Fetching questions and bringing answers, `/take` and `/answer` | 300 in 10 seconds |
| Opening the stream of news, `/events` | 60 a minute |
| Everything together | 500 in 10 seconds |

After changing them: `docker compose build caddy`, then `docker compose up -d`.

What they do not do:

- They do not limit how many `/events` connections one address keeps **open**, only how fast it opens them. An hour is enough to open 3,600. Each counts as somebody on the page if it has another name, and has a vote on which script hung a browser.
- People behind one address, such as a school or a mobile network, share one limit. The server's own tells them so: "A lot is coming from the internet connection you share right now."
- Someone with many addresses gets the limit many times.

**Tell your players what happens to their keys.** Your server never receives them. The player's browser speaks TLS with the provider, and your server passes on sealed bytes; [Models and keys](../README.md#models-and-keys) says how. But your server also sends the code of the page. You, or somebody who breaks into your machine, could change that code to take the keys, and players would not notice. So they have to trust you, and should use a key made only for your site, with a spending limit. The key panel says both. Say it too where you invite people.

**What is logged.** `docker compose logs` shows starts, errors, refused connections, and one line for each tunnel: when, which provider, which step, how long, how many bytes and why it ended. Caddy keeps no list of visits. If it logs an error with an address, the visitor's private id in it is replaced.

**Taking things down.** Nothing is checked before it goes live. The providers filter some content, but the player's own browser brings the answers, so a changed browser can get around that filter. Look at the reports often.

1. Visitors report with the flag at the top of the page, below a prompt, or in the sticker pack.
2. Open `https://YOUR-PAGE/admin` and log in with the admin key.
3. The most reported comes first. Look at it, then take it down or ignore it. It leaves the page, the history and every open browser at once.
4. Look at the later versions listed with it. They may hold the same thing.
5. A takedown can be undone, because the content stays in the files on your machine and in your backups. If the law wants it erased, you have to do that by hand.

You are the one who publishes what the crowd makes. Find out what the law where you live asks of you.

**Also read** [Before going public](../README.md#before-going-public). It has what no setup can solve, such as forms that ask for keys.

## How much it can take

Measured with 2,000 simulated viewers on the same machine, the server held to 2 cores, **without** Docker, Caddy, HTTPS or a real network:

| | 200 prompts at once | 2,000 people throwing reactions |
| --- | --- | --- |
| CPU, of one core | About 16% | About 30% |
| Memory of the main process | 73 MB | 76 MB |
| Sent to each viewer | 3.1 KB/s | 8.4 KB/s |

- 2,000 viewers at 8.4 KB/s are about 17 MB/s, or 135 Mbit/s. Your line may be full before your CPU is.
- The server code of pieces runs in a second process: 64 MB with one such piece, 513 MB with 40 that had all filled their memory. 40 is the most the site allows. `app` may use 1 GB, `caddy` 512 MB, `egress` 128 MB.
- Prompts wait in one line of 300 for everyone, at most 10 under way for each person, and 24 are cooked at once, at most 3 for each person and 12 for each address. If the line is often long, raise `BURNERS`.
- One site is one `app` container. Do not start a second one on the same data.

## When something is wrong

Look at the logs first: `docker compose logs --tail 50 app`, and the same for `caddy` and `egress`.

| What you see | Why, and what to do |
| --- | --- |
| `set it in .env` | A setting is missing. See [Settings](#in-env) |
| `port is already allocated` or `address already in use` | Something else on the machine uses port 80 or 443. Stop it |
| `app` restarts again and again | Its log says why. `ADMIN_KEY_FILE needs at least 32 characters`: make the key again. `EACCES` for `/run/secrets/admin_key`: do the `chmod` of step 4 |
| `belongs to another event log` | The files do not fit together, for example after half a restore. Restore all of them from one backup |
| No certificate for the page | The domain does not point here, or port 80 or 443 is closed on the way. Check step 1 and the firewall |
| No certificate for the stage | The DNS token is wrong or is for another domain. Caddy's log says what the provider answered. After changing the file: `docker compose up -d --force-recreate caddy` |
| `too many certificates` in Caddy's log | The authority's weekly limit. Wait, and do not delete the volume `caddy-data` |
| The page opens, the stage stays empty | The stage's domain fails. Open `https://s1.YOUR-STAGE-DOMAIN/stage`: it must answer with an empty page and no certificate warning |
| A prompt or a key check ends with "This site cannot reach this provider right now" | `docker compose logs app` has a line for the tunnel that ends with `unreachable`. See `docker compose logs egress`: `refused` names an address that is not on the list; `no connection` means that the machine itself does not get there |
| Every key check ends with "The key could not be checked", and `app` logs no tunnels | The WebSocket at `/wire/` does not get through. Does a proxy in front pass on WebSockets? See [above](#behind-a-reverse-proxy-you-already-have) |
| `egress` logs `no connection` or `closed without a word`, with `through` in the line | The ssh tunnel to your other machine. `docker compose logs tunnel` says why. `closed without a word` means that the other machine does not get to the provider |
| Many people get 429 at once, or read that a lot comes from the connection they share | They arrive under one address. Is there a proxy in front, such as Cloudflare's orange cloud, or an AAAA record? See step 1 |
| Every POST request gets 500, and `app` logs `the proxy sent no address in X-Client-IP` | Something other than this project's Caddy hands the requests to `app`, or its image is older than `compose.yaml`: `docker compose build caddy`, then `docker compose up -d` |
| POST requests get 403 `origin` | The page was opened under another name than `SHELL_DOMAIN` |
| Open pages say "Connection lost" again and again, about every 30 seconds | Something in front of the site buffers `/events`; see [above](#behind-a-reverse-proxy-you-already-have) |
| Open pages still say "Connection lost" after a restart | They try again by themselves, at most 30 seconds apart. If many share one address, some have to wait longer, because Caddy lets each address open 60 streams a minute |
| `/admin` answers 404 | The server has no admin key. See [The admin key](#the-admin-key) |
