# PVE Coin

A pump.fun coin on Solana whose creator fees buy the coin back and burn it.

    trades -> creator fee (SOL) -> flywheel wallet -> buy PVE + burn it, in one transaction

| Folder | What it is |
| --- | --- |
| `bot/` | Wallet creator, launcher, flywheel bot, status viewer |
| `docs/` | Website, logo (`coin.png`) and coin metadata |
| `deploy/` | VPS installer and guide |
| `test/` | Tests that run against pump.fun's real programs in a local VM |

## Launch it from a phone

Follow [deploy/PHONE.md](deploy/PHONE.md). Everything runs on the server; the phone only needs a browser.

## Launch it from a computer

Do this on your own computer, with Node.js 22 or newer.

1. **Install and test.** `npm install`, then `npm test`.
2. **Make the wallets.** `npm run wallets`. Back up the `keys` folder offline and never share it.
   No genuine helper will ever ask for those files.
3. **Upload the logo and metadata.** Upload `docs/coin.png` to an IPFS host such as Pinata. Put its
   link and your website in `docs/metadata.json`, then upload that file too. The metadata link
   **cannot be changed after launch**.
4. **Set up.** Copy `.env.example` to `.env` and fill in `METADATA_URI`.
5. **Practise on devnet.** Get free test SOL at https://faucet.solana.com for both wallets. Then:
   - `npm run launch` rehearses and sends nothing
   - `npm run launch -- --live` launches
   - `npm run bot:once` runs one cycle. Small test trades may not earn enough fees, so send the
     flywheel 0.1 test SOL to see a buy and burn.
6. **Go live.** Clear `MINT`, set `RPC_URL` to a private mainnet RPC, and send real SOL: about 0.05
   to the launcher (plus any team buy) and 0.05 to the flywheel. Rehearse, then launch with `--live`.
7. **Update the site.** Fill in `docs/config.js`, then host the `docs` folder on any static host.
8. **Keep the bot running.** Put it on a VPS with [deploy/VPS.md](deploy/VPS.md). Run only one copy.

`npm run status` shows fees waiting and coins burned.

## Good to know

- **Never keep your own SOL in the flywheel wallet.** The bot spends everything above the gas reserve.
- **Buybacks depend on volume.** The creator fee measured about 0.3% on the bonding curve, so
  100 SOL of trading funds about 0.3 SOL of buybacks. pump.fun can change its rates.
- **It relies on trust in you.** Whoever holds the flywheel key could stop the bot or take the fees.
  The website says so.
- **Say only what is true.** If you make a team buy, set `teamBuySol` in `docs/config.js`. Don't
  promise profits, and don't trade against yourself to fake volume; that is illegal in many places.
- **Get local advice.** Tax and securities rules for coins vary by country.
- **pump.fun changes its programs often.** If cycles start failing, update both `@pump-fun` packages
  and run `npm test` with `test/fixtures` deleted, so it fetches the current programs.
