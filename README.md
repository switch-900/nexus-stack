# Nexus Stack

> **This copy is the Nexus Stack Showcase**: the stack with its starter game replaced by one page that uses every part of it, including a simulated crowd of up to 2,000 players. It builds, tests and publishes exactly as the stack does. See [SHOWCASE.md](SHOWCASE.md).

A starter kit for games and apps that live on Bitcoin as inscriptions, and in Bitmap.

The heavy parts (3D engine, physics, wallets, multiplayer, Bitmap data) are **already inscribed**. Your game loads them from the chain, so the file you inscribe holds little more than your own code. The starter builds to about 6 KB.

[![Ready to inscribe: open here](https://img.shields.io/badge/Ready_to_inscribe-Open_here-f7931a?style=for-the-badge&logo=bitcoin&logoColor=white)](https://switch-900.github.io/nexus-stack/inscribe.html)
[![Play it on ordinals.com](https://img.shields.io/badge/Play_it-on_ordinals.com-1b2233?style=for-the-badge)](https://switch-900.github.io/nexus-stack/)

> These buttons open the **Nexus Stack starter**, built from this repository. In your own copy, replace `switch-900.github.io/nexus-stack` in both links with `YOUR-NAME.github.io/YOUR-GAME` (after [turning on your test page](#optional-test-it-on-ordinalscom-before-inscribing)), or they will keep opening the starter instead of your game.

## Quick start

### 1. What you need

- [Node.js](https://nodejs.org) 22 or later (`node --version` shows yours)
- [Git](https://git-scm.com)
- Chrome or Edge, for the checks in step 5

### 2. Get your own copy

On [the GitHub page](https://github.com/switch-900/nexus-stack), click **Use this template**, create your repository, then clone it:

```
git clone https://github.com/YOUR-NAME/YOUR-GAME
cd YOUR-GAME
```

No **Use this template** button? Click **Fork** instead, or clone this repository directly.

### 3. Run it

```
npm install
npm run dev
```

Open **http://localhost:4000**. The first load reads from the chain, so give it a few seconds. You should see:

- a field of blocks: one for each transaction in Bitcoin block 840000
- your player, which you move with **WASD** or the arrow keys (on a touch screen, your left thumb); drag to look around
- a line at the top showing the number of parcels and other players

To try multiplayer, open the same address in a second window and put the two side by side. After a few seconds each should show `other players: 1`. A higher number means other people are using the same unchanged game name, which step 4 fixes. A window shows `offline` while it connects; if it stays that way, the multiplayer relay could not be reached, and the rest of the game still works.

Add `?bitmap=800000` to the address to visit another district, or `?nick=alice` to set your name.

### 4. Make it yours

| File | What to do |
|---|---|
| `src/config.js` | **Do this first.** Set your game's `name`, `title` and starting Bitmap. |
| `src/main.js` | Your game. Changes show in the browser when you save. |
| `index.html` | The page around your game: styles, and the hint text at the bottom. |

> **Why the name matters:** it is also your multiplayer room name. Two games with the same name put their players in the same room. The build warns you until you change it.

Add your own files anywhere in `src/`, but leave `src/stack/` as it is so you can [take updates](docs/GUIDE.md#taking-stack-updates).

### 5. Check it

```
npm run preflight
```

This takes a few minutes. It runs the unit tests, checks that every library is still on chain, then tests the stack and your built game in a hidden browser. It ends with `all passed`.

It uses public servers, which limit how many requests they accept. If a check fails while reading the chain, wait a minute and run it again. Lines marked `SKIP` depend on the multiplayer relay or another outside service and do not fail the run.

The check of your game only confirms that it loads without errors. It does not know what your game should look like, so play it yourself too.

### 6. Build and try the real file

```
npm run build
npm run preview
```

Open **http://localhost:4001** and play it. This is the exact file you will inscribe, with the same security rules ord applies. **Run both commands again after every change:** `preview` shows the last build.

Read the build report. It shows the size and an estimated fee. Fix any line starting with `!` before you inscribe.

### Optional: test it on ordinals.com before inscribing

Your repository can publish a test page that runs your latest build on ordinals.com.

1. Once only: in your repository, open **Settings → Pages** and set **Source** to **GitHub Actions**. (Until you do, the **test page** workflow shows as failed.)
2. Push to `main`. When the **test page** workflow finishes, open `https://YOUR-NAME.github.io/YOUR-GAME/`.

The page goes straight to your game on ordinals.com. Add `?bitmap=800000` or `?nick=alice` to the address as usual.

When you are happy with it, press **Ready to inscribe** in the corner: the [0rdinals inscriber](https://0rdinals.com/oodinals#json) opens with that build already loaded (see [step 7](#7-inscribe) for what to check there). The button is only on the test page: it is not part of the file you inscribe. The test page is public, so anyone who has the address can see your game and use the button.

| If | Then |
|---|---|
| You see "No build payload found" | Your browser dropped the hand-off. Add `?frame` to the address. |
| Your wallet does not respond | The page that loads your game can cut off wallet extensions. Test the wallet with `npm run preview` or on the real inscription. |

It is close to an inscription, not identical: [what differs](docs/GUIDE.md#the-test-page).

### 7. Inscribe

```
npm run build:inscribe
```

This builds your game, compresses it, and opens a page showing the file, its size, any warnings and any developer fee. Click **Open in the inscriber**: the [Oodinals inscriber](https://0rdinals.com/oodinals#json) opens with your game already loaded. Nothing to copy or upload.

In the inscriber, connect your wallet, set the fee rate, **check every amount**, and inscribe.

- **Tip the dev:** the inscriber has its own optional tip, separate from everything here. When last checked, it was already counted in the total at **5,000 sats**. Set it to what you want, including 0.
- **Developer fee:** inscribing through this button or command adds a **2,500 sat Nexus Stack developer fee** to your transaction, on top of network fees. It is shown before you open the inscriber. The setting is in `inscribe.config.json`: this is an open-source project, so you can see it and change it.
- **Inscribing costs bitcoin and cannot be undone**, so play the preview first. No build from this stack has been inscribed in testing yet.

If you published the test page, the same button is at `https://YOUR-NAME.github.io/YOUR-GAME/inscribe.html`.

**Using a different inscription tool?** Inscribe **one** of these from `dist/`, with content type `text/html;charset=utf-8`: `index.html.br` with content encoding `br` (smaller and cheaper), or `index.html` if your tool cannot set an encoding. Do not compress either again.

Some libraries (multiplayer, wallets, Bitmap data) follow their newest version on chain, so they can change after you inscribe. To lock them, see [Inscribing in detail](docs/GUIDE.md#inscribing-in-detail).

## If something goes wrong

| What you see | What to do |
|---|---|
| `STAND-IN LAYOUT (no ord server)` | The chain could not be read, so this is a made-up district. Check your connection and reload. An inscribed game shows an error instead. |
| Loading is slow, or errors say `429` or `403` | The public server is limiting requests. Wait a minute, or [use your own ord server](docs/GUIDE.md#using-your-own-ord-server). |
| `No Chrome, Edge or Chromium found` | Install one, or set `CHROME_PATH` to its location. |
| Port 4000 is in use | Use the address the dev server prints. |

## Learn more

- **[Guide](docs/GUIDE.md):** [wallets, ownership and multiplayer](docs/GUIDE.md#writing-a-game), [name and Bitmap search boxes](docs/GUIDE.md#search-boxes), [React](docs/GUIDE.md#react-three-fiber), [2D with Phaser](docs/GUIDE.md#2d-with-phaser), [all commands](docs/GUIDE.md#commands), [what has and has not been tested](docs/GUIDE.md#what-is-tested-and-what-is-not)
- **[Library catalogue](docs/INSCRIPTIONS.md):** which on-chain library to use for which job
- **[Library exports](docs/EXPORTS.md):** what each one provides

## Licence

MIT. The on-chain libraries belong to their authors and carry their own licences.
