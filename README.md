# Too Many Cooks

One web page, one AI button, and everyone changes the same page at the same time.

![A visitor types one sentence into a guestbook while nine others repaint the wall, change the letters, the send button, the dumplings on a turning plate and the timer, swap left and right, and let it rain dumplings. The sentence is never interrupted.](docs/film.webp)

<sub>The answers of the model were written beforehand; everything else really happened as you see it. See [The film](#the-film).</sub>

- Type what you want changed. Your prompt becomes a comet that moves as it is queued, planned, written and served.
- Prompts about different things land side by side. Prompts about the same thing go live at once too, whoever made it. If two were written at the same time, both changes stay, and where they meet the later one wins, there alone. If they cannot run together even after a second answer, the later one takes the whole piece. On the screen a piece changes at most once in two seconds, and then to its newest version. Only wiping a page that is not empty is put to the room, in a 15-second vote. A tie wipes it.
- Whoever loses a piece to someone else's prompt is told, and gets it back with one click, without a key. Whoever has only some changes covered is told in how many places, also if it was by a prompt of their own; the click then brings back their whole version. Two people who change the same piece back and forth see which round it is; ten quiet minutes end the count.
- Every change is kept as an event. The timeline marks the big moments, any change can be seen before and after with a line you can drag, and the whole story plays in about 30 seconds.
- A list shows what everyone asked for and what came of it.
- Anyone can throw reactions at the page, and everyone on it sees them fly. No key needed.
- Anyone with a key can have a sticker drawn from one sentence. It moves, joins the pack of the whole site, and everyone can throw it.
- Prompts stay as they were written. Anyone with a key can have one translated into the language of their interface, right in the list.
- Players pick a model, paste their own API key and pay for their own prompts. The key stays in their browser and never reaches the server; see [Models and keys](#models-and-keys). Without a key anyone can still watch, vote and play.
- Pieces can share data, so the crowd can make guestbooks, scoreboards and games for many players.
- The interface follows the browser's language. The crowd's own words are never translated.
- The crowd's code runs in a sandboxed iframe on another origin. A script that never ends is stopped, and the rest of the page goes on; see [When a script hangs](#when-a-script-hangs).

## Run it

Needs Node 22 or later. It has two dependencies: the JavaScript engine for the server code of pieces, and `ws` for the [tunnels to the model providers](#models-and-keys).

```sh
npm ci               # once, before the first start
npm start            # http://localhost:4747, players bring their own keys
DEMO=1 npm start     # no keys: a demo cook answers
npm test
```

The demo cook has a few canned dishes. It uses no network and costs nothing. Try `下雨`, `来一只猫`, `背景改成红色`, `guestbook`, `score` (a game for everyone who is watching), `shop` (a second page), `door` (a way there), `3d`, `physics`, `disco` or `gravity` (effects on the whole page), `three columns` (moves everything), `theme` (one look for all pieces), or `死循环` to hang the stage on purpose. The same words make the same dish, so asking twice changes nothing and says so.

By default the stage lives on `http://s<number>.localhost:4747`, so the browser has to resolve `*.localhost` to the local machine.

To put it on the internet with Docker and HTTPS, follow [docs/deploy.md](docs/deploy.md).

`npm test` runs every test on your machine; some of them need Linux. CI runs the same tests on the maintainer's own machines and reports each push to `main` as the commit status `pool-ci`. It never starts by itself for a pull request from outside: the maintainer reads the code first, then starts it for that commit.

## Pages

The site has pages, each at its own address: `/` is `home`, and `/p/shop` is `shop`. A page exists as long as it has pieces. A prompt changes the page its player is on, unless it names another.

A page holds 24 pieces besides its background, effects and theme, and 200,000 characters of code. Beyond that its oldest piece sinks. Event logs written before there were pages do not load. Older logs load as they are, but a version from before pieces could be moved does not start on a log with a move in it; see [going back](docs/deploy.md#go-back-to-the-version-before).

### Room for everyone

This is a playground, so whoever just plays should never notice these rules. They are there so that nobody can fill the site alone. The numbers are in `server/pages.mjs`, `server/kitchen.mjs`, `server/limiter.mjs`, `server/daily.mjs` and `server/world.mjs`.

| Rule | Each browser | Each address | Whole site |
| --- | --- | --- | --- |
| Prompts, also those of "Think again" | 10 in a row, then one every 20 seconds | 60 in a row, then one every 3 seconds | |
| Prompts that are not done yet: in line, being cooked, or [waiting for their player](#when-the-player-leaves) | 10 | 60 | 300 in line |
| Prompts being cooked at once | 3 | 12 | 24 |
| Opening pages | 6 in 10 minutes | 60 in 10 minutes | |
| Pages that only one browser has changed, without home | 3 | | |
| What changes add to the history in one day, UTC | 2 MB | 20 MB | 200 MB |
| Stickers | 3 in a row, then one every 10 seconds | 10 in a row, then one every 20 seconds | 20 drawn at once |

- As soon as somebody else changes a page, it belongs to everyone and counts for nobody. Changing a page that is there is not opening it, and a prompt that failed has opened nothing.
- A place for a prompt is free as soon as one is live, has failed or was taken down. A prompt that is refused for another reason does not count against how fast one may send.
- For the day, all that a change writes to the event log counts: its code, its notes and what is said about it. Bringing a version back writes it once more, so it counts too. A prompt that is being cooked when the limit is reached still lands. What the site and its owner do by themselves counts for nobody and is never refused.
- Bringing back, voting, reporting and reactions are not counted with the prompts.

| On the whole site | At most |
| --- | --- |
| Pieces | 240 |
| Pieces with server code | 40 |

A page that is on its way counts like one that is there. The rules are checked when a prompt arrives, before it is planned and, because the plan may name another page, once more before the call that writes. So at most the cheap first call is paid for. Bringing a version back to a page that is not there opens it too.

When the whole site is full, for either of the last two rows:

1. The piece that sinks comes from a page that nobody is on and that one person, or people at one address, alone have made; of those, the page that has gone longest without a change. After those come the other pages that nobody is on, in the same order.
2. Home, and pages with somebody on them, never lose a piece because another page grows.
3. If there is somebody on every page, no new page can be opened, and a page that grows gives up its own oldest piece. A piece with server code on a page that has no other such piece is refused, after it was written, because only then is it known.
4. A page that was let in just before the site became full still lands. The site is then over its limit, by at most one page for each burner, until somebody leaves a page and the next change lands.

**Who is one person?** Whoever has the same browser id. The server does not know which API key somebody uses. An id is free, so there are limits for each address as well, wide enough for a school or an office behind one address. They only limit how fast and how much: people at one address are never taken for one person when they open pages, vote, or bring something back. Only when the site is full does a page that one address alone has made go first. An IPv6 address counts with its whole /64. The server keeps only a salted hash of the address, with a new salt at every start, and only in memory. It is never written, logged or sent. After a restart the limits for addresses begin anew; what each browser and the site have used that day is read from the event log.

The server sees the address of whoever connects to it. Behind a proxy that is the proxy, so everyone would share one limit: set [`TRUST_CLIENT_IP`](#other-settings).

The first button at the top lists the pages, with the people on each, and opens new ones. Going somewhere moves only the visitor who goes. The crowd's own doors:

- `<button data-go="shop">` in a piece, or `go("shop")` in its script. A link to `/p/shop` works too; every other link does nothing.
- Each visit needs a click or a key press of its own, so no page can send people away before they have done anything.

### When the connection breaks

A page that is open connects again by itself, also after the server was down. It waits between one second and four, by chance, and the upper limit doubles with each try up to 30 seconds, so that a crowd does not come back all at once. When the tab comes back into view or the network returns, it tries at once. Until there is news again, the header says that the connection is lost, in place of the number of people. Then what the server says holds: pieces that have not changed keep running, and what is being typed stays. What happened meanwhile is in the list of changes and is not announced. Prompts that were not done when the server stopped are lost, but their text is not: the first tab the player looks at puts it back into the field, one prompt after the other, if it is less than half an hour old.

A connection can also be dead without anybody being told. So the server sends the event `beat` on `/events` every 10 seconds, and a page that hears nothing for 30 seconds, neither news nor a beat, connects again. Before a message of more than 16 KB a beat says how many bytes are coming, and the page waits one second longer for each 1,000 of them, so a slow line is not taken for a dead one. A proxy in front of the server must not buffer `/events`, or the news and the beats do not arrive in time.

### When the site is upgraded

A page that is open loads itself again when it connects to a server with another version. The version is a hash of the files in `public/` and the menu of models, made when the server starts. It is written into the page, and it is the first message on every stream.

- What was typed for a prompt, a sticker or a new page stays, with the cursor, and so does the page the visitor was on. The text is kept in the tab's `sessionStorage` until the page is back. A key that was only half entered is never kept.
- The page waits while someone composes letters with an input method, while a dialog such as the one for the key is open, and while a prompt is being sent.
- What a player had reached in a piece is lost, unless the piece keeps it in shared data. So are an open replay and the note about a prompt that came to nothing.
- Only files that have changed are fetched again. The address of each has a hash of what is in it, so browsers keep it for good; the page lists the addresses in an import map. A browser that does not know import maps asks for each file and is told if it is still the same.
- The server reads and compresses the files in `public/` once, when it starts. After changing one, start it again.
- The page is sent with `cache-control: no-store`. A cache in front of the site that keeps it all the same would hand out the old version again and again, and the page would not stop loading itself. So do not put one there.

## When a script hangs

Some browsers, Safari among them, may run the stage and the main page in one process. An endless loop then stops both. So the help is in the scripts themselves:

1. Before a script runs, the stage puts a count into every loop and every function of it, on the same lines. A script that goes on for 3 seconds without a pause gets an error thrown. Its piece leaves this visitor's page, and everything else goes on where it was.
2. That cannot end a single call that never returns, such as a regular expression that tries everything, nor code that a script makes from text. If the stage says nothing for 5 seconds, the main page opens a new one. Where the main page hangs too, the visitor has to load it again, and the new page finds in `localStorage` whose turn it was. Either way that script is held back.
3. If it was nobody's turn, nobody is blamed. The next stage lets every script run by turns, also for each frame. Should that one hang outside of a turn as well, the script that started last is held back, in this browser alone.

A script that is held back does not run in this browser for a day, and a note names its piece, with a button to try again. A script is known by the prompt that last changed it (`run`), so a version that only got another color is held back as well, and one with a new script is not.

`POST /crash?me=...` with `{"run"}` tells the server. Once at least half of the people who are here have reported the same script, the server takes it down for everyone:

- Here is whoever has a stream (`/events`) open, on any page of the site. Someone with many tabs is one person with one vote. Only their votes count, so names that are made up change nothing.
- A page that hung votes before its new stream is open. That vote waits, for ten minutes at most, and is counted when the stream opens. At most 5,000 people can have votes waiting, and a report about a script that is not on the site is ignored.
- With one or two people here, one is half. And whoever opens as many streams under different names as there are people here can take a script down, or keep one up. The [limits for each address](docs/deploy.md) make that slower, not impossible.

A page that reports what the one before it left behind adds `"tab"` and `"ms"`, how long ago that turn began. That counts only if the stream of that tab stayed for 5 seconds after it: a tab that crashes or is closed loses its stream at once, and then nothing hung.

All pieces share one page with the stage, so a piece can change what every script uses, such as the methods of lists. So the names the stage reports, and what counts the time of each script, are kept where no other piece can reach them, and only what the main page really sent is run. A piece can still change a method that another script calls itself. If that call never returns, or calls back again and again, it is the other script that seems to hang. Only a page of its own for every piece would prevent that.

What the counting changes for a script:

- The text of a function, as `String(fn)` gives it, has the counting in it, and code made from that text fails, because the names of the counting are not there. Text the script writes itself works, but is not counted.
- Three seconds are the limit for honest work, too. A script that has to calculate for longer should wait in between, for example for the next frame.
- It costs time. In Chromium on our test machine a loop over every pixel of a full-HD picture took 5.2 ms with it and 4.8 ms without. Small functions pay most: 2 million calls of a tiny one took 10 ms and 4.6 ms. The stage is 71 KB compressed, 38 KB more than without the counting and its parser.
- A script the parser cannot read runs without the counting, so only the second and the third point protect from it.
- A page that hangs still counts as a viewer, although it cannot report anything until it is loaded again.

The parser is [meriyah](https://www.npmjs.com/package/meriyah) 7.4.7, in `public/lib/meriyah-7.4.7/`, unchanged from the npm package and under the ISC license, which lies beside it. It is part of the stage and is not given to pieces.

## Libraries

A piece gets a library with `const THREE = await use("three")`. Scripts may use top-level `await`.

| Name | Version | File in `public/lib/` | SHA-256 |
| --- | --- | --- | --- |
| `three` | [three](https://www.npmjs.com/package/three) 0.187.0 | `three-0.187.0/three.core.js` | `613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578` |
| | | `three-0.187.0/three.module.js` | `104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341` |
| `anime` | [animejs](https://www.npmjs.com/package/animejs) 4.5.0 | `animejs-4.5.0/anime.esm.min.js` | `a19015a1a92d52025a2fb6703b6d67eadd1cc2aeaf880770e96e04cf6aa07be1` |
| `matter` | [matter-js](https://www.npmjs.com/package/matter-js) 0.20.0 | `matter-js-0.20.0/matter.min.js` | `72d30be0f579eb02ce1e0b6f9d359a4f392e6837e5a26ba8be5dbee7f88e24ae` |

All three are under the MIT license, which lies beside each. They come unchanged from the npm packages. The parser in the same folder is none of these and has [another license](#when-a-script-hangs).

- A library is loaded when a piece first asks for it, and all pieces share one copy. The main page fetches the text and hands it to the stage, which imports it from a `blob:` address. The stage itself still may not load anything. The files are sent compressed, and browsers keep them for good: the path holds the version, so a new version needs a new path.
- When a change needs a piece's script started again, the old script stops first, then the new one starts out of sight, and the two change places in one frame once it has drawn, or after a second. Typing, choices, the cursor, scrolling and what `keep` holds go on; a first value the source has changed becomes new. While someone composes letters with an input method in the piece, the change waits.
- When a piece is replaced or removed, or the visitor goes to another page, its render loops, physics runners and animations stop and its WebGL contexts are given back.
- A browser allows only so many WebGL contexts (Safari 16, Chrome on Android about 8), so the stage uses at most 12, or 6 on touch screens. When they run out, the piece that has had one longest becomes a still picture. It starts again when there is room or when someone touches it. One piece can have 3.

## Effects

A piece named `effects` changes its whole page. There is one per page, and it is a change like any other: it has its place in the history, can be replaced and can be removed.

- It is not in a shadow root. Its `<style>` applies to `.page`, which holds everything, and to `.piece`, one for each piece, with its name in `data-name`. Its other HTML lies over the page.
- Its script also gets `page` and `pieces()`, the outer elements of the pieces that are there now.
- When it goes, those outer elements are thrown away and new ones take over the running pieces. What a script changed inside a piece, or on `document` some other way, is not undone.
- It cannot be shown by halves. A comparison shows the side that has more of the screen.

## Moving things

A prompt such as "put everything into three columns" or "the cat to the left" moves pieces and does nothing else. The model is shown where things lie, never their code, and answers with new boxes.

- The pieces glide to their new places. Their scripts go on, and so do typing, focus, timers and 3D. For people who have asked their system for less motion the pieces are there at once.
- However many pieces it moves, it is one change: one line in the list, one step in the replay, and a comparison shows both places.
- A move does not make a piece yours. Its author, its code and its version stay as they were.
- Whoever made one of the pieces is told, and one click takes the whole move back, except where something has been moved again since. Then the move before it holds again, and can be taken back as well. The mover can put the layout back from "My work".
- If a move and a change of the same piece are made at the same time, both stay.

## The theme

A prompt such as "make every button pixel art" writes the page's theme: one style sheet for the insides of all its pieces, also of those that are made later. There is one per page. It is a piece named `@theme` in the list of changes, so it can be replaced, removed, compared, reported and brought back like any other, and no script starts again when it changes.

- It comes after a piece's own `<style>`, so where both say something with the same weight, the theme wins. A more specific rule, an inline style or `!important` in the piece is stronger.
- It cannot reach what is drawn on a canvas, nor the `effects`. A script that sets `root.adoptedStyleSheets` itself takes the theme off its piece.
- It loads nothing, moves nothing, and on a piece as a whole it may only set fonts, text, color and variables. [server/theme.mjs](server/theme.mjs) checks that.
- It cannot be shown by halves. A comparison shows the side that has more of the screen.

## Reactions

The round button above the prompt opens the tray. Pick a reaction, then click or tap the page; hold for more. The button or Esc ends it, and clicks reach the crowd's page again. With a keyboard, Enter on a reaction throws it. The last button in the tray hides everyone else's; the browser remembers that.

- A reaction is an id from `public/reaction-set.js` and a place in percent of the page. The server takes nothing else, and stores and logs nothing. Each person can throw 10 a second, 20 at once.
- Everyone on a page is sent the same bytes: for each reaction how many there were, and up to 5 of the places. A browser recognizes its own by reaction and place and does not show them twice. The rest of a big number pops up anywhere or comes down as rain.
- At most 180 are in the air at once, 80 on touch screens and 40 with reduced motion, where they only fade. Slow frames lower that further.

| | Up to 400 viewers | 2,000 viewers |
| --- | --- | --- |
| Sent to each viewer, at most | 10 KB/s | 2.5 KB/s (5 MB/s for everyone together) |
| Sent every | 0.1 s | 0.2 s |
| A browser that keeps throwing sends every | 0.2 s | 1 s (2,000 requests a second in all) |

The first reaction after a pause goes out at once. Prompts, duels, votes and shared data go before reactions, and a slow viewer misses them.

## Stickers

The plus in the tray opens everyone's stickers. Describe one, and the player's own model draws it with the player's own key; pick one, and it is thrown like any other reaction. Making one shows each step, what went wrong and what it cost. There are no uploads.

- The model answers with one animated SVG. `server/sticker-check.mjs` reads it with a parser of its own and builds a new drawing from a list of allowed elements, attributes and values. An attribute whose name does not exist in SVG is left out, as a browser would (`server/sticker-names.mjs`). Anything else is refused: scripts, event attributes, styles, `foreignObject`, images, `use`, filters, links, addresses other than `#id`, doctypes and entities. So is a drawing that does not move.
- What is kept and sent is that new drawing as JSON, never an SVG that could be opened as a page. Browsers use it only as a picture, in an `<img>`, a cursor or on the canvas.
- A browser need not move an animated SVG that is drawn on a canvas. So `public/sticker-film.js` computes 24 still pictures of one round, and the canvas shows the one for the moment. At most 16 stickers are kept that way, about 25 MB; with more in the air at once, the others are not drawn until one of them rests. With reduced motion the first picture is shown.
- A sticker is known by a short id, and only that travels with a reaction. The drawing comes from `GET /sticker/<id>`. Browsers keep it, but ask each time whether it is still there, because it may have been taken down. `GET /stickers` is the pack.
- How often each was thrown is counted together for 5 seconds and takes at most a fifth of the bytes that reactions may use. An open pack is fetched again 15 to 20 seconds after it has changed.

| Limit | Value |
| --- | --- |
| The pack | 200 stickers; a new one replaces the one nobody has thrown for longest |
| Each person | 10 in the pack, after which their own oldest unused one goes; the page has one drawn at a time; 3 in a row, then one every 10 seconds |
| Drawn at once | 20 for the whole site. There is no line: the next one is refused |
| One drawing | 8,000 bytes, 60 shapes, 40 animations, rounds of at most 3 seconds; 2 minutes to answer |

`POST /sticker` orders one. The answer has the question for the model and a ticket. The player's browser [asks the model](#models-and-keys) and brings the whole drawing with `POST /sticker/done`, which says whether it is in the pack or why not. The error codes are in [Requests and error codes](#requests-and-error-codes). If the player leaves before that, there is no sticker, and the provider still charges for what it has drawn. Only the first 6 characters of a maker's public id are shown.

The pack is in `<EVENT_LOG>.stickers.jsonl` and the counts are in `<EVENT_LOG>.sticker-uses.json`, saved at most once a second. A crash can lose the last second of counts.

## Shared data

A piece's script gets a `shared` object. A piece is known by its page and its name together. Each piece has its own data, which stays when the piece gets a new version. When the piece is removed or the page is wiped, the data is sealed: nobody sees it, and it comes back with any version from before that.

| Call | What it does |
| --- | --- |
| `shared.get(key)`, `shared.all()` | The value now, or all of them as an object |
| `shared.set(key, value)` | Stores any JSON value; `null` deletes the key |
| `shared.add(key, n)` | Adds to a number on the server, so scores never overwrite each other |
| `shared.push(key, item)` | Appends to a list, which keeps its newest 100 items |
| `shared.on(key, fn)` | Calls `fn(value, key)` at once, with `undefined` if there is no value yet, and then on every change. `"*"` means every key; with no keys yet it is called once with `undefined` and `"*"` |
| `shared.send(message)`, `shared.onMessage(fn)` | A message to everyone watching, the sender included; never stored |

Writes return a promise of `true`, or `false` when refused; the reason is in the console. A value changes locally only once the server has it. In replay, `shared` is empty and refuses every write.

| Limit | Value |
| --- | --- |
| Key, value, message | 64 characters, 8 KB, 1 KB |
| Keys and size per piece | 200 keys, 64 KB |
| Size per page | 96 KB, and 192 KB for home |
| Whole site | 768 KB, of which 192 KB are kept for home. Data that comes back may go over a limit, and then nothing can grow until there is room |
| Sealed data | 2 MB for the whole site. The page with the most of it drops what it sealed longest ago; home does only when it has more than 1 MB |
| Requests per person | 20 a second, 40 at once |
| All shared data sent to all viewers | About 400 KB per 0.1 s, half for values and half for messages, and never more than 4 KB of each per viewer |

Over the sending budget, values wait and only the newest one of each key is sent; messages are refused. A newcomer's first copy is sent whole and is not counted. Prompts and votes always go first.

The data is saved next to the event log as `<EVENT_LOG>.shared.json`, at most once a second and when the server is told to stop. A crash can lose the last second. At startup the data catches up with the changes that came after it was saved. A file in the old format, a plain list, or one from another event log is refused with a message; move it away to start with empty data.

The stage may not load or send anything by itself; [What keeps the stage apart](#what-keeps-the-stage-apart) says how, and what is left. Requests go to the main page, which treats them as untrusted and passes them on. All pieces run in one stage, so **a piece can pretend to be another one** and change its data. That is accepted here.

When a piece is replaced, its timers, its `shared` listeners and its listeners on `document` and `window` stop. Listeners on `document.body`, or on a document reached some other way such as `root.ownerDocument`, do not.

A script, what it resumes after an `await`, its answers and news from `shared`, and its timers of 100 ms or more run only after the main page has noted whose turn it is, so an endless loop there is blamed on the right piece. Once a script's top level has finished, its animation frames, faster timers and events run without that. A loop there is blamed on the newest script, which may be the wrong one. The same goes for an `await` on something else, such as an image that loads.

## Bringing a version back

`POST /restore?me=...` with `{"rev": 12}` puts back the version that change 12 made, if the same person wrote it, and `"page"` puts it on another page. It lands like any other change: it is live at once, is in the history and starts its server code. Each person has 26 at once and one more every two seconds. The data it shared comes back too, unless it was dropped for space, and the data of the piece it replaces is sealed in its turn. On another page it is a copy, which starts without data.

With the number of a move it puts the mover's layout back, or, for anyone whose piece it moved, takes the move back; see [Moving things](#moving-things).

| Answer | Meaning |
| --- | --- |
| 403 `author` | Someone else wrote it |
| 404 `rev` | That change made no version and moved nothing |
| 409 `live` | It is there already |
| 410 `down` | It hung browsers and was taken down |
| 429 `fast` | Too many at once |
| 409 `own-pages`, 429 `pages-fast`, 503 `site-full` | It would open a page, and may not; see [Room for everyone](#room-for-everyone) |
| 503 `server-full` | There is no room for one more piece with server code |

## Languages

The server picks the language from `Accept-Language` and sends the page already written in it, with only that language's words. If the browser's language changes, the words change in place. To add a language, add `public/i18n/<tag>.json` with the same keys as `en.json`, and all the plural forms the language needs; the tests check both. Right-to-left languages also need an entry in `server/language.mjs`.

### Translating a prompt

Below each prompt in the list, and below the one the replay stands at, is a button that translates it with the viewer's own model and key. Without a key it opens the key panel, and the translation goes on once there is one. The translation appears below the original, says what it cost, and is folded away by another click. It is kept in the memory of that page only: our server never gets it, nobody else sees it, and a reload forgets it.

`POST /translate` with `{"rev", "lang", "provider", "model"}` takes the number of a change and never a text, so it cannot serve as a translator for anything else. It answers with the question for the model, a ticket, and the prices from which the browser works out the cost. Each person has 10 at once and one more every two seconds. The model gets the prompt as a quoted string and is told that nothing in it is an order. It does not think, or as little as it can, has 45 seconds, and may answer with up to 1,500 characters.

## Models and keys

The menu of providers and models is `PROVIDERS` in `server/menu.mjs`. The first provider is the default, and so is the first model of each. The server sends the menu with the page and accepts nothing that is not on it.

**The server never receives a player's key.** The player's browser speaks TLS with the model provider itself, and the server only passes the sealed bytes on:

1. The server writes the question for the model and tells the player's own tabs about it. One tab takes it and gets a ticket, which is good for this one question and one tunnel.
2. The tab opens the tunnel, a WebSocket at `/wire/<provider>`. The server connects it to that provider and to nothing else. Inside, the browser checks the provider's certificate, and only then sends the question and the key, encrypted.
3. The browser decrypts the answer and brings its text to the server, part by part. The key is not in it.

**What this assures:** neither the server nor its logs, nor anyone on the way to the provider, gets the key. The server does know the questions, which it wrote, the answers it is brought, and how many bytes went through.

**What it does not assure:** the code of the page comes from the site. Whoever runs the site, or breaks into it, can change that code so that it takes the key, and players would not notice. So you still have to trust the site.

**Make a key only for this site, and give it a spending limit.** Then a key that gets out costs little and can be deleted without harm. The panel says so too.

- A key is kept in the browser's `localStorage`, one per provider, after the provider has accepted it in a free request. That request goes through a tunnel as well.
- Requests are made in `public/ask-worker.js`. Its content security policy lets it reach the tunnels and the TLS library, and nothing else.
- The stage, where the crowd's code runs, is on another origin and is never told the key. A piece can still ask for it; see [Fake key boxes](#fake-key-boxes).

**The server has to take the browser's word** for what the model said:

- The tokens used, and so the cost shown, are what the browser reports. The number is shown to that player alone, and nothing depends on it.
- A changed browser can bring any text as the answer. What it brings goes through the same checks as every answer, but nobody can tell whether a piece was made from its prompt, or by a model at all. The list says so.
- For the same reason a provider's content filter can be got around. If you run a site, look at the [reports](#before-going-public) often.

### The TLS library

This is what lets the browser speak TLS inside the tunnel. `tls/` holds its source, a thin layer over [rustls](https://github.com/rustls/rustls), and `public/lib/sealed-tls-1.0.0/` what was built from it, with the licenses of all it contains. `tls/build.sh NEW_DIR` builds it again in a container with fixed versions and gives the same bytes; `tls/BUILT` has their SHA-256, and a test compares.

- It speaks TLS 1.3 only, and only to `api.deepseek.com` and `generativelanguage.googleapis.com`.
- For DeepSeek it trusts Amazon Root CA 1 to 4 and nobody else, for Gemini GTS Root R1 to R4 and nobody else. **If a provider moves to another authority, its requests fail until there is a new version:** change `tls/roots/`, raise the version in `tls/Cargo.toml` and in the folder's name, build, and deploy.
- It does not ask whether a certificate was revoked.

### Fake key boxes

A piece can draw a box that looks like the real one. So the stage looks at everything a visitor pastes, drops, types, composes or has filled in before any piece does. What looks like a DeepSeek or Gemini key goes no further, and the main page shows a notice that no piece can cover.

| Where | What happens to a key |
| --- | --- |
| Pasted, dropped or filled in on the stage | No piece gets any of it |
| Typed on the stage | It is stopped as soon as it is certain. A piece has seen the first 14 to 18 characters by then, seldom up to 22, and 42 of the one new Gemini key in about 5,000 that has no digit |
| In a prompt | It is not sent, and the text comes back with `[key]` in its place. The server refuses it as well: 400 `secret` |
| In shared data, a call to server code or the name of a page | The main page and the server refuse it. The main page also knows the player's own key backwards, in the usual encodings and in parts, from 20 characters on |

It looks for the shape of a key, so it cannot stop everything:

- a keyboard that a piece draws on the screen, and that is clicked
- a key without its beginning ("enter only the last half"), or with other characters mixed in. The first letters of someone who clicks into a box and types at once may still go to the main page; that is no way past it, because the main page then tells the stage which beginning it was (`sk-`, `AIza`, `AQ.` or a part of one, never a letter after it), and no piece hears of it
- what a piece has encrypted or shifted before it sends it on
- the first characters of a key that is typed, see above
- a key that is read aloud, or is in a picture or a file
- keys of other providers that look different

Games get every key press as it is, also held down. A word such as `disk-` followed at once by 16 hexadecimal digits, or by letters with digits in four places, is taken for a key when it is typed, but not when it is pasted whole.

### What keeps the stage apart

- **The content security policy** in `server/origins.mjs`: nothing may be loaded or sent, except pictures and media from `data:` and `blob:`. Only the stage's own scripts run, known by their hashes, and code that they start themselves. So a frame inside the stage runs no script, and neither does an attribute such as `onclick="..."`; use `addEventListener`.
- **The sandbox**: no forms, no windows, no storage, and an origin of its own.
- **`public/stage-doors.js`** takes away what the policy does not cover, before any piece runs: WebRTC, reading the clipboard, rewriting the document, `EditContext` and closed shadow roots.
- **`public/stage-stay.js`** keeps a piece from loading the stage's page again or sending it elsewhere: the page calls that off with `window.stop()` before the next one has come, and all pieces go on. Nobody is blamed or skipped. Pictures that are being loaded at that very moment may fail, which shows only if a piece does it all the time. "Play again" still works: when a visitor has clicked on a piece or pressed a key in it, and its own script does it, the main page starts a new stage at once, one for each click.
- A new stage, also if the page has left all the same, comes with all its pieces and the shared data; what they had in `keep` or in variables is lost. No script is skipped or reported for it either. After a click or a key press on the stage the new one plays at once. Otherwise it waits: a second between two starts, then twice as long each time, up to ten seconds, until a stage has played for ten seconds.

This is not quite the same as no network. Tried with Chromium in December 2026, `<link rel="prerender">` still sends a request to any address, and a frame, or the stage itself, that is sent to another address still makes the browser look up its name before the policy stops it. No code on a page can prevent the last one. So a piece can tell a server elsewhere what it knows, and that someone is watching. That is why a key must not get into the stage in the first place. `dns-prefetch` and `preconnect` could not be tried, and neither could Firefox and Safari.

## How a prompt is cooked

Each prompt takes two calls of the model, and a third if the answer cannot be used or does not hold when it is tried. The server writes each question, and the [player's browser asks it](#models-and-keys).

1. **Plan.** A cheap call without deep thinking sees a list of the pieces and what this visitor asked for lately. It says which piece the request is about, what kind of change it is, and whether the writer has to think.
2. **Write.** The model sees the whole code of that one piece, its notes, the earlier requests about it and the errors its script threw in its author's browser. Of the rest of the page it sees one line for each piece, and at most three other pieces' code if the plan asks for them. It answers with edits ("find this, put that") or with whole new code.
3. **Try.** What was written with thought is played before it goes live, in hidden sandboxed frames in its author's browser: up to four parts of at most 4 seconds, with a clock turned by hand and an empty `shared`. The model writes a check for its own change, which returns whether it holds and what it saw. The old version is played as well: a check that is content with that one too counts for nothing, and new errors, emptied lists, an empty canvas or a picture that has stopped are noticed without any check. A change that loads the page again fails too. The effects are not tried.
4. **Mend.** An edit that does not match, an answer that leaves code and place exactly as they were, a script that does not compile, server code that fails or a change that did not hold goes back once, with what was wrong. After that it goes live whatever comes out, and its author reads what was seen. If only the check was no good, a new check is enough and the code stays as it is.

If neither answer can be used, nothing goes live and the prompt fails with one of these. The last answer decides:

| Reason | What the player reads |
| --- | --- |
| `code` | The code it wrote does not run |
| `same` | It is like that already, nothing changed. Try other words. |

If someone else has changed the piece since the model was shown it, the two changes are put together, and the result is compiled, measured, tried and played like new code. If it does not run, that counts as an answer that cannot be used: the model gets the newest code, where the piece lies now, and what was wrong. If that does not help either, the later change takes the whole piece, which stays where it lies unless the change has moved it. If the piece changes while the mixture is played, it is played once more with the newest version; after that it goes live as "Not tried out" unless it failed.

One prompt gets at most two answers, whatever was wrong, and 8 minutes for them. If its author has left when it is to be tried, or the browser says nothing for 25 seconds, the change goes live and is marked "Not tried out". The check never goes live. The browser fetches a draft from `GET /draft` and answers with `POST /tried`; only the author can do either.

- It thinks about bugs, new features, big new things and every complaint, and always when the piece has known errors, when an answer is mended, and when the player presses "think again" beside a result of the last ten minutes.
- What is sent has a fixed budget however full the page is: 5,700 tokens for the plan, 32,000 to write, 68,200 to mend. `server/context.mjs` has the share of each part.
- The notes say what a piece is, what has to stay and what does not work yet. The model writes them for whoever changes the piece next. They are kept with each version, and go to the browser of whoever changes the piece, as a part of the question.
- The player sees what the prompt cost, from the token counts the provider reports and the prices on the menu. The [browser passes the counts on](#models-and-keys).
- A failing model is never replaced by another one or by the demo cook. If the server cannot reach the provider, the prompt fails with `model-unreachable`: "This site cannot reach this provider right now. Try again later, or choose another provider."

### Server code is as good as public

The questions go through the browser of whoever sent the prompt, so that person can read them:

- the whole code of the piece, with its server code, its notes and the errors of its script
- the code of up to three other pieces the plan asks for. A changed browser can write the plan itself and name any piece of the site
- what was seen when the change was tried. If it did not hold, that is also written into the notes, for whoever changes the piece next

The page itself shows nobody the server code, but anyone can get it this way. **So never write a secret into it as a constant:** no password, no answer to a riddle, no hidden number. Make it with `random()` while the code runs and keep it in a variable. The model is told this, too.

### When the player leaves

The player's browser asks the model, so a prompt needs an open tab of its player until it is done. While a tab is asking, it keeps the screen on, if the browser allows that.

- **When somebody counts as away:** nobody has come for a question for 15 seconds, or the tab that took it has had neither its tunnel nor its `/events` for 15 seconds. The prompt then says "Waiting for you to come back" and gives up its burner, so somebody else's can be cooked.
- **When they are back:** as soon as the player looks at a tab of the site in the same browser, the prompt is first in line. It goes on with the step that was cut off, which is the plan, the answer or the second answer. That step starts from its beginning; the steps before it stay done.
- **What it costs:** what the provider had written before the break is charged all the same, and then the whole step again. The cost shown does not have the part that was cut off, because no count came for it.
- **When it is given up:** after 10 minutes away, all absences of one prompt together, it fails with `away`. The same step is asked at most 5 times; if the fifth is cut off as well, the prompt fails, too. Time away does not count towards the 8 minutes.

If only the tunnel breaks and the tab is still there, the step is asked again at once. That counts as one of the 5 times.

### Requests and error codes

Every POST of the main page has the browser's private id in its address, `?me=...`, and a JSON body. Errors are `{"error": "<code>"}`. Any POST can get these:

| Answer | Meaning |
| --- | --- |
| 403 `origin` | It does not come from the main page |
| 400 `me`, 400 `body` | There is no id, or the body is too long or not JSON |
| 400 `old` | There is an `apiKey` in it. Only a page that is older than the server sends one. The key is not used, kept or logged |
| 400 `secret` | Something in it looks like a key. Answers of the model are not looked at |

| POST | Body | Answer | Errors |
| --- | --- | --- | --- |
| `/prompt` | `{"prompt", "page", "provider", "model"}` | 202 `{"id"}` | 400 `empty`, `page` or `model`; 409 `own-pages`; 429 `own-prompts`, `fast`, `network-busy`, `pages-fast` or `day-full`; 503 `site-full`, or `full` when 300 wait in line |
| `/prompt`, to think again about an answer of the last ten minutes | `{"again": "<job id>", "provider", "model"}` | 202 `{"id"}` | 400 `model`; 410 `gone`; 429 `own-prompts`, `network-busy`, or `fast` after 3 at once and one more every 10 seconds; 503 `full` |
| `/take`, to get a question | `{"id", "n", "tab"}` | 200 `{"ticket", "provider", "body"}` | 400 `bad`; 409 `taken`, another tab has it; 410 `gone`, it is off |
| `/take`, to say that the player is back | the same with `"n": 0` | 202 `{}` | 410 `gone`, the prompt was not away |
| `/answer`, to bring a part of an answer | `{"ticket", "at", "text"}`, and `"end"` with the last one | 200 `{"at"}`, how many characters are there | Without a code: 400, it makes no sense; 409 `{"at"}`, go on from there; 410, nobody waits for it any more |
| `/sticker` | `{"prompt", "provider", "model"}` | 200 `{"id", "ticket", "body"}` | 400 `empty` or `model`; 429 `fast` or `network-busy`; 503 `full` |
| `/sticker/done` | `{"ticket", "text", "usage"}` | 200 `{"ok": true, "usd"}`, or `{"why", "what", "usd"}` if it was not let into the pack | 400 `bad`; 410 `gone` |
| `/translate` | `{"rev", "lang", "provider", "model"}` | 200 `{"ticket", "body", "rates"}` | 400 `lang` or `model`; 404 `rev`, no prompt was behind that change; 410 `down`, it was taken down; 429 `fast` |
| `/key-ticket`, for the tunnel that checks a key | `{"provider"}` | 200 `{"ticket"}` | 400 `model`; 429 `fast` |

- What the codes about limits mean is in [Room for everyone](#room-for-everyone).
- The question comes on the player's own `/events`, as `{"n", "step"}` beside the prompt it belongs to. `body` is the whole request for the provider, without the key.
- `"end"` is `{"ok": true, "usage"}` or `{"error", "usage"}`, where the error is `key`, `balance`, `rate`, `length`, `declined`, `unreachable` or `other`.
- In the demo, `/take`, `/sticker` and `/translate` also give the answer, as `canned`. The page plays it, and there are no tunnels.

**The tunnel** is a WebSocket at `/wire/deepseek?ticket=...` or `/wire/gemini?ticket=...`. It is refused with 403 from another origin, 404 for another provider, 410 if the ticket is used up or its question is off, and 429 with more than 5 tunnels open for one person, 16 for one address or 64 for the whole site. The browser may send 1 MB through it. What may come back is 2 MB for a plan or a translation, 8 MB for a sticker or an answer without thinking, 24 MB for an answer with thinking, and 256 KB for a key check. If the server ends the tunnel, the WebSocket's close reason says why, for example `unreachable`, `late` or `over`.

## Trying models

Two commands show how good the answers are. The first costs money and needs the network. It uses the site's own kitchen and questions, but asks the providers directly, with your keys and without a tunnel. The second runs the code the models wrote, so give it no network. Both need `npm ci`.

```sh
node tools/eval-run.mjs --suite edit --models deepseek-flash --concurrency 10 < keys > edit.jsonl   # keys: one line, {"deepseek":"...","gemini":"..."}
node tools/eval-judge.mjs < edit.jsonl
```

| Suite | What it asks | What counts |
| --- | --- | --- |
| `triage` | 59 requests in the words people use; only the plan | Should think and did not, should not and did, the right piece |
| `edit` | 14 stories: 10 go on from a real game and a full page, 4 (`keep-...`) change a script whose state has to go on | A simulated player tries the result: do 80 % of the living mushrooms walk 24 pixels in ten seconds, does the player get on and jump? |
| `new` | 29 single requests, most of them for something new | The answer can be read, compiles, and its server code runs |
| `page` | 3 requests to move things and 3 for a theme | Read off the boxes and the style sheet: nothing overlaps or reaches over the edge, what was asked for is where it should be, the theme passes the site's own check and has the rules asked for, and nothing else has changed. Whether it is beautiful is for you to say |
| `sticker` | 10 stickers in Chinese and English | The drawing is let into the pack; otherwise what it was refused for |

- `--cases id,id`, `--repeat n` and `--effort low|medium|high|max` narrow or widen a run. Results are one line of JSON each, so those of several runs can be joined with `cat`.
- `--cap` (default 1 dollar) counts every running call at the most it could cost, so many calls side by side need a higher cap than they spend. Ask one model per command.
- After `--seconds` (default 150) what is still running is cut off. The judge lists such runs as "not run" and leaves them out of the rates.
- Changes are tried as on the site, but by the simulated browser of `tools/play.mjs`, in a process of its own without environment, key or files other than the project's. It has no DOM, so pieces without a canvas, pieces that load a library with `use` and checks that click are "none". It draws nothing either, so what a check says that reads pixels is not counted. Code that breaks out of it could still open network connections; see `tools/trial-apart.mjs`.
- The judge says how many passed with the first answer and after they were sent back, and how often the trial said yes and the judge says no. That last number is the one to watch.
- "Unknown" means that the simulated player did not find the game's variables. It is not counted as passed.
- Whether a player is still "thrown back" is told by five players who know the holes from the game's own map and jump before them, before mushrooms and when something stops them. Three have to reach the flag, and three of them together, without the best and the worst, may be thrown back at most half as often as before.

## Who is who

A browser makes up a private id, which is what lets it vote and send prompts as that person. The server turns it into a public id with a salted one-way hash, and only the public id is stored or sent to others. The salt is in `<EVENT_LOG>.salt`. Keep that file private and keep it with the event log: without it, everyone becomes a stranger to their own earlier changes.

## Other settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4747` | The port; `0` takes any free one, and the first line of output says which |
| `LISTEN_HOST` | `127.0.0.1` | The address the server listens on. The default lets in only the same machine; a container needs `0.0.0.0` |
| `SHELL_ORIGIN` | `http://localhost:PORT` | Origin of the main page; POST requests from any other origin are refused |
| `STAGE_ORIGIN` | `http://s{n}.localhost:PORT` | Origin of the crowd's code. `{n}` must be in the first label; it changes on every rebuild |
| `EVENT_LOG` | `data/events.jsonl` | The history, one event per line, loaded again at startup |
| `ADMIN_KEY` | | The secret of whoever takes things down, at least 32 characters, or the server does not start. With it there is a page for that at `/admin`; without it everything under `/admin` is 404. A login lasts 12 hours or until the server restarts |
| `ADMIN_KEY_FILE` | | A file that holds that secret, instead of `ADMIN_KEY`. With both, the server does not start |
| `BURNERS` | `24` | How many prompts are cooked at once; up to 300 more wait in line, [10 for each person](#room-for-everyone) |
| `TRUST_CLIENT_IP` | | `1` takes the visitor's address from the header `X-Client-IP`. Set it only behind a proxy that writes this header itself and throws away what the visitor sent, and if nobody can get past the proxy. A request without the header then fails. Without the setting the header means nothing |
| `DEMO` | | `1` starts the server with the demo cook instead of real models |
| `DEMO_PACE` | `1` | Delay multiplier for the demo cook; smaller is faster |

## Load test

With the server running in demo mode (`DEMO=1`):

```sh
npm run crowd -- 200 200 100     # viewers, prompts, players
```

The crowd has no keys. It takes the questions about its own prompts as a browser does, and plays the demo's answers that come with them. For a server that is not in demo mode, set `FAKE_MODEL` to the address of a stand-in for the provider. The crowd asks it directly, so this does not test the tunnels.

It prints the answer codes, the slowest answer, the traffic per viewer, how long a change takes to reach a viewer, the longest gap between updates, and how far the prompts came. `SHELL_ORIGIN` points it at another address, and `HOLD_MS` (default `15000`) sets how long it keeps watching. Players are optional and flood the shared data of the score game. The prompts really change the page. After the first eight, each has a number of its own, because a dish that is there already is no change.

The crowd comes from one address, so of the prompts it sends at once only [the first 60](#room-for-everyone) are accepted and the others get 429. The numbers for 200 prompts below are from before there was that limit, and from when the server played the demo's answers itself.

For reactions, everyone on one page and all throwing:

```sh
DEMO=1 node --import ./tools/load-probe.mjs server/index.mjs     # prints the server's load every 5 seconds
node tools/react-crowd.mjs 2000 2000 20                          # viewers, throwers, seconds; STICKERS=1 throws the pack too
```

It also sends two prompts a second, always the same four, so most of them end as failed. That does not change what it measures.

Measured with 2,000 viewers, the server held to 2 cores, and the crowd simulated on the same machine, so without a real network:

| | 200 prompts at once | 2,000 people throwing reactions |
| --- | --- | --- |
| Server CPU, of one core | About 16% | About 30% |
| Server memory, without the process for server code | 73 MB | 76 MB |
| Sent to each viewer | 3.1 KB/s | 8.4 KB/s, of which reactions 2.5 KB/s |
| Delay | All accepted, the slowest answer after 113 ms; a change reached viewers after 77 ms (median), 106 ms (99th percentile) | Reactions every 0.2 s, longest gap 207 ms |

When a piece of 13.8 KB is changed, those who have the version before it are sent what is new, compressed:

| Change | The whole text | What is new |
| --- | --- | --- |
| A color | 4.8 KB | 0.24 KB |
| Some words | 4.8 KB | 0.26 KB |
| A few lines of its script | 4.8 KB | 0.34 KB |
| Another piece in its place | 4.0 KB | 2.3 KB |

With 2,000 viewers, two such changes a second and six prompts being written, that is 3.0 KB/s for each viewer in place of 10.4 KB/s. Updates came every 100 ms, 99% of them within 104 ms.

When the site is upgraded with 2,000 pages open, they all load themselves again. Measured three times each, on a machine that was busy with other work:

| | One file has changed | Every file has changed |
| --- | --- | --- |
| Until everyone had the new page | 4.0 s, nearly all of it the wait before connecting | 8.4 to 9.5 s |
| Requests, and what was sent | 12,000, 53 MB | 110,000, 253 MB |
| Pages that failed to load | 0 | 0 |
| Gap between updates meanwhile, 99th percentile | 107 to 117 ms | 114 to 119 ms |
| Server CPU, of one core, and memory | 52 to 58%, 141 MB | 68 to 78%, 187 MB |

Chrome drew 120 frames a second under the reactions, the slowest in 9 ms; with its CPU slowed down six times, 86 a second, the slowest in 21 ms.

## The film

`tools/film.mjs` films somebody who types one sentence into a guestbook while nine others change the colors, the letters, the button, the 3D plate, the clock and the layout around it, and the last one makes it rain dumplings. **The answers of the model were written beforehand**, in `tools/film/pieces.mjs`, so it costs nothing. The browsers ask a stand-in for the provider directly, without the tunnel and its TLS. All else happens as it is seen: the real server, ten browser identities, no cuts, and every picture at the time it was taken. The nine have asked their browsers for less motion, which spares the machine.

```sh
node tools/film.mjs out     # needs Playwright with Chromium, and ffmpeg with libx264 for film.mp4
```

It is a test, too. It fails, and makes no `film.mp4`, unless the characters typed are the characters sent, the focus was never lost, the clock and the plate never jumped, all nine changes are in the history and stayed live, and no page had an error. A slow or busy machine fails it.

## Memory

The server code of pieces runs in a process of its own. It took 64 MB with 1 such piece, 71 MB with 21, and 513 MB with 40, the most the site allows, when all of them had filled their memory. Plan for that on top of the main process.

## Files

| File | What it does |
| --- | --- |
| `server/index.mjs` | HTTP server |
| `server/world.mjs` | The shared page: events, the vote on a wipe, bringing versions back, quarantine |
| `server/pages.mjs` | Who has changed and opened which pages, who may open one more, what sinks when the site is full, and how many prompts one person may have under way |
| `server/blame.mjs` | Whose script a version runs, and what was taken down for hanging or breaking |
| `server/tabs.mjs` | How long each tab was there, to check a report that it hung |
| `server/hung.mjs` | Who is here and who says that a script hung, and when that is half of them |
| `server/landing.mjs`, `server/mix.mjs`, `server/merge.mjs` | Bringing together changes to one piece that were made at the same time |
| `server/moves.mjs` | Reads what the model answers when a prompt only moves things |
| `server/theme.mjs`, `server/outline.mjs` | What a page's theme may hold, and what its writer is told of the pieces instead of their code |
| `server/history.mjs` | The list of changes, and the page at any past moment |
| `server/tugs.mjs` | Counts the rounds when two people change one piece back and forth |
| `server/shared.mjs` | The data pieces share, and its limits |
| `server/sealed.mjs` | The shared data of pieces that have left their page |
| `server/runner.mjs`, `server/sandbox/` | Runs the server code of pieces in a process of its own |
| `server/origins.mjs` | The two origins and their content security policies |
| `server/reactions.mjs` | Merges the reactions, and their limits |
| `server/svg-parse.mjs`, `server/sticker-check.mjs`, `server/sticker-names.mjs` | Reads a drawn sticker, and what is allowed in one |
| `server/sticker-rules.mjs`, `server/sticker-studio.mjs`, `server/sticker-demo.mjs` | What the model is told, ordering a sticker and handing it in, and the demo's |
| `server/stickers.mjs`, `server/sticker-disk.mjs` | The pack, and its files |
| `server/translate.mjs`, `server/translate-rules.mjs` | The question that translates the prompt of a change, and what the model is told |
| `server/live.mjs` | What each viewer is sent, ten times a second |
| `server/version.mjs`, `public/text-delta.js`, `public/incoming.js` | A piece that changes: whoever has the version before it is sent only what is new of its text, everyone else all of it |
| `server/files.mjs` | The files browsers are sent: read and compressed once, each at an address of its own for each content |
| `server/build.mjs`, `public/upgrade.js` | The version of the site, and loading an open page again when there is another one |
| `server/takedown.mjs`, `server/reports.mjs`, `server/desk.mjs`, `server/admin.mjs`, `server/admin-page.mjs` | What is down, what was reported (kept in `<EVENT_LOG>.reports.jsonl` with public ids; keep it private), what can be done about it, and the login |
| `server/http.mjs` | Reading and sending JSON |
| `server/wire.mjs`, `server/client-hello.mjs` | The tunnels through which a player's browser speaks TLS with its provider, and the check of whom it wants to speak with |
| `server/egress.mjs` | The only way out for the server's container: a proxy to the model providers and to nothing else |
| `Dockerfile`, `compose.yaml`, `deploy/`, `.env.example` | The setup described in `docs/deploy.md` |
| `server/language.mjs` | Picks the language and writes the page in it |
| `server/kitchen.mjs` | The prompt queue |
| `server/identity.mjs`, `server/limiter.mjs` | Public ids, the marks of addresses, and how often a person and an address may do something |
| `server/daily.mjs` | How much the history may grow in one day |
| `server/patch.mjs` | Reads a cook's answer: a line of JSON, then HTML or edits |
| `server/cook-demo.mjs`, `server/dishes-shared.mjs`, `server/dishes-fx.mjs` | The canned demo cook |
| `server/triage.mjs`, `server/context.mjs`, `server/tokens.mjs` | The plan, and what the model is sent under its budget |
| `server/edits.mjs`, `server/notes.mjs`, `server/past.mjs`, `server/faults.mjs`, `server/recent.mjs` | Edits, notes, earlier requests, browser errors, and answers that can be tried again |
| `server/trials.mjs`, `server/cover.mjs` | Changes that wait for their trial and what it showed; what a piece draws and hides |
| `public/trial.js`, `public/trial.html`, `public/trial-play.js`, `public/trial-clock.js`, `public/trial-shared.js` | Trying a change in its author's browser |
| `tools/trial-apart.mjs`, `tools/trial-child.mjs` | The same for the eval, without a browser |
| `server/instructions.mjs`, `server/prices.mjs` | The instructions for the model that writes, and what a call costs |
| `server/menu.mjs`, `server/questions.mjs` | The menu of models, and the whole request a model gets at each step |
| `public/provider-stream.js`, `tools/key-cook.mjs` | Reads what a provider answers; a cook that asks with a key, for the eval only |
| `server/remote-cook.mjs`, `server/tickets.mjs`, `server/absence.mjs` | A cook without a key, whose answers the player's browser brings; the tickets for that; and whether the player is away |
| `public/index.html`, `public/style.css` | The main page |
| `public/shell.js` | Prompts, and the watchdog that rebuilds a hung stage |
| `public/ledger.js`, `public/held.js` | Whose turn it was when a page hung, for the page after it, and the scripts this browser holds back |
| `public/light-dismiss.js` | Closes a dialog with a click outside, for browsers that do not do it themselves |
| `public/lead.js` | Tells the stage which beginning of a key was typed on the main page just before the keyboard went there |
| `public/pace.js` | How long a new stage waits when a piece keeps loading the page again |
| `public/steady.js` | Shows each piece's newest version, at most one every two seconds |
| `public/votes.js`, `public/taken.js` | The vote on a wipe, and the note to someone who has lost a piece |
| `public/notes.js` | At most two bars above the prompt, the open tray counted, and a lost piece first |
| `public/site.js`, `public/places.js`, `public/place.js` | The page the visitor is on, and the way to the others |
| `public/stream.js` | The connection that brings the news, and when it is tried again |
| `public/panel.js`, `public/keys.js` | Choosing a model, and the player's keys |
| `public/asking.js` | Answers the server's questions with the player's own model, and goes on after a break |
| `public/ask.js`, `public/ask-worker.js`, `public/provider-ask.js`, `public/sealed-fetch.js`, `tls/` | Asks a provider from the browser, through a tunnel the server cannot read |
| `public/errand.js`, `public/canned.js`, `public/cost.js` | One question for a sticker or a translation; playing the demo's answers; what an answer cost |
| `public/awake.js` | Keeps the screen on meanwhile |
| `public/key-shape.js` | What the keys of the providers look like, for the stage, the main page and the server |
| `public/own-key.js`, `public/beware.js` | Finds keys in what the stage sends on, and the notice about a fake box |
| `public/view.js` | Shrinks the page beside the open list |
| `public/feed.js`, `public/feed-list.js`, `public/spots.js` | The list of what everyone did, and what it points at on the page |
| `public/translate.js`, `public/offers.js` | The button that translates a prompt, and what stands below each prompt |
| `public/report.js` | The form that reports a prompt or a sticker |
| `public/down.js` | What was taken down, so that the page can drop it |
| `public/entered.js` | The ring that shows when the keyboard is in the crowd's page |
| `public/replay.js`, `public/timeline.js`, `public/pager.js` | Replay, before and after, and the marks |
| `public/shared-link.js`, `public/shared-hub.js` | Shared data in the main page and in the stage |
| `public/piece-scope.js` | What a script is given: timers, `document` and `window` that end with their piece |
| `public/i18n.js`, `public/i18n/` | The interface's words |
| `public/stage.html` | Draws the pieces and the effects, and runs the crowd's code |
| `public/stage-stay.js` | Keeps a piece from loading the stage's page again or sending it elsewhere |
| `public/stage-guard.js`, `public/stage-doors.js` | Keeps API keys out of the stage, and closes the ways out that the policy leaves open |
| `public/stage-turns.js` | One script at a time, so the shell knows whose code hangs |
| `public/stage-pulse.js`, `public/lib/meriyah-7.4.7/` | Puts the counting into a script that ends it after 3 seconds, and the parser for that |
| `public/stage-smash.js` | The old version breaking apart |
| `public/stage-glide.js` | A moved piece gliding to its new place |
| `public/stage-skin.js` | The theme of a page, as one style sheet that all its pieces share |
| `public/stage-morph.js` | Changes a running piece in place when its script and its elements stay the same |
| `public/stage-handover.js` | When the script has to start again: finds the elements that both versions have, hands over what the visitor did in them, and shows the new version once it has drawn |
| `public/stage-keep.js` | `keep(name, init)`, which carries a script's state over to its next version |
| `public/stage-links.js` | `go` and `data-go` |
| `public/libs.js`, `public/stage-libs.js`, `public/lib/` | The libraries |
| `public/stage-slots.js` | Shares out the WebGL contexts |
| `public/fx.js` | Comets and sparks |
| `public/admin/` | The page of whoever takes things down, in English only; its files are there only with an `ADMIN_KEY` |
| `public/reactions.js`, `public/reactions.css`, `public/reaction-set.js` | The reactions button and tray, throwing, and the reactions there are |
| `public/reaction-own.js`, `public/reaction-swarm.js`, `public/reaction-sky.js` | Telling my own from the others', what is in the air, and drawing it |
| `public/stickers.js`, `public/stickers.css`, `public/sticker-order.js` | The pack in the tray, and making a sticker |
| `public/sticker-film.js`, `public/sticker-sheets.js` | The pictures of one round, and the sheets the canvas draws from |
| `tools/react-crowd.mjs`, `tools/load-probe.mjs` | The load test for reactions |
| `tools/crowd.mjs`, `tools/player.mjs` | The load test, and those of both crowds who send prompts |
| `tools/film.mjs`, `tools/film/` | The film, and what it checks |
| `tools/eval-run.mjs`, `tools/eval-judge.mjs` | Asking real models, and judging what they made |
| `tools/eval-suites.mjs`, `tools/eval-cases.mjs`, `tools/eval-triage-cases.mjs`, `tools/eval-turn-cases.mjs`, `tools/eval-keep-cases.mjs`, `tools/eval-page-cases.mjs`, `tools/eval-sticker-cases.mjs`, `tools/eval-scenes.mjs`, `tools/fixtures/` | What the eval asks, and the pages it starts from |
| `tools/eval-checks.mjs`, `tools/play.mjs`, `tools/play-worker.mjs` | What a good answer has to show, and the simulated player |
| `test/` | Unit tests |

## Before going public

The setup in [docs/deploy.md](docs/deploy.md) takes care of HTTPS, the stage's domain, the network and the limits by address. If you run the server some other way, these four are up to you.

- **Give the stage its own domain.** Use a wildcard subdomain of a domain that serves nothing else, such as `STAGE_ORIGIN=https://s{n}.stage.example`, with wildcard DNS, a wildcard certificate and a reverse proxy in front of the server; [the setup](docs/deploy.md#put-it-on-the-internet) has the last two. Recovery depends on the browser giving a new subdomain a new process. Browsers may group subdomains of one registrable domain into one process. Tried on a real domain with Chromium 159 on 2026-12-22, with one viewer: a piece with an endless loop was dropped and a new stage was there after about 5 seconds, while the main page never stood still for more than about 50 milliseconds. Firefox and Safari have not been tried.
- **Cut the server code off from the network.** The engine that runs the server code of pieces has no network, but if someone breaks out of it, Node 22 does not stop its process from opening connections. [The setup](docs/deploy.md#security) lets the server's container reach only the model providers.
- **Illegal content.** Nothing is checked beforehand and nothing goes by itself. Do not rely on the providers' content filters, which a changed browser [can get around](#models-and-keys), and look at the reports often. Visitors report with the flag in the header, below a prompt or in the sticker pack, without a key; whoever holds `ADMIN_KEY` takes down; `/admin` lists what was reported, the most reported first, and takes down, undoes or ignores with one click. Later versions that began with a thing or were merged with it are listed with it, to be decided on one by one. A preview there runs only on request, in a frame of the stage's origin and without shared data. A takedown covers one prompt with every copy of what it made, or one sticker: it leaves the page, the history, `/at`, the replay and shared data at once, its server code stops, no model hears of it, and a restart changes nothing. It is one more line in the event log, and the content itself stays in the files on the server, so that it can be undone; whoever must erase it for good has to do that by hand. The version before does not come back by itself. A later version of the same piece may still hold the same thing and keeps its shared data, so look at the other versions in the item and take them down one by one. An open page drops it from the screen, the replay, the list, the tray and its memory as soon as it hears of it, and starts a new stage if it had drawn it; the list then says that the site owner took something down. A changed browser can still keep what it was sent. The number of reporters is only a hint, because anyone can make up more ids.
- **Limits per person.** The queue shares its burners fairly between people, but a person is only an id the browser makes up for itself. Anyone can invent more ids, which also give more votes. The limit on shared data is per id too; the limits per piece, per page and on sending hold for everyone together. Key checks are limited per id and to about 5 a second for everyone together. Prompts, stickers, opening pages and what the history grows by are [limited for each address as well](#room-for-everyone), so there a new id is not enough, but someone with several addresses gets the limit several times.
- **Limit by address.** The server has some, see [Room for everyone](#room-for-everyone), but behind a proxy it needs `TRUST_CLIENT_IP` to know the visitors apart. [The setup](docs/deploy.md#security) sets that, and more limits in Caddy. They do not cover how many `/events` connections one address keeps open: each counts as somebody on the page.
- **HTTPS.** The main page needs it: without it, anyone on the way can change the page's code and take the players' keys. [The setup](docs/deploy.md#put-it-on-the-internet) has it.
- **Fake key forms.** The crowd's code can draw a form that asks for a key. What looks like one is stopped before a piece gets it, but [not every trick](#fake-key-boxes) is, and what a piece knows [can leave the browser](#what-keeps-the-stage-apart). Tell your players to make a key only for your site, with a spending limit. The real panel is a dialog over the whole page, outside the stage.
- **Real models.** All four models on the menu were tried with the eval on 2026-12-21; the results are in the comments of `server/menu.mjs`. Small changes to the instructions since then have not been tried again; see [Trying models](#trying-models).

## License

[MIT](LICENSE). The libraries in `public/lib/` are other people's work, each under the license that lies beside it.
