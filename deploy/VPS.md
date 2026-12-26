# Run the bot on a VPS

Do this after `npm run launch -- --live`, with `MINT` filled in in `.env`.

**1. Rent a server.** The smallest plan with 1 GB of memory is enough. Choose **Ubuntu 24.04** and
add an SSH key when asked, instead of a password. Turn on two-factor login at the provider: anyone
who gets into that account can reach the bot's wallet.

**2. Stop the bot on your computer** (Ctrl+C), so only one copy runs.

**3. Upload.** In a terminal in your `pve-coin` folder, with the server's address in place of `SERVER_IP`
(and the right path to the zip):

    scp /path/to/pve-coin.zip .env keys/flywheel.json root@SERVER_IP:

Send only `flywheel.json`. The launcher key stays with you.

**4. Install.**

    ssh root@SERVER_IP
    apt update && apt install -y unzip
    unzip -o pve-coin.zip && bash pve-coin/deploy/setup-vps.sh

It ends with "Running." If your provider logs you in as another user, such as `ubuntu`, use that
name in place of `root` and put `sudo` before `apt` and `bash`.

**5. Turn on the firewall.** The bot needs no open ports, only your own SSH login:

    ufw allow OpenSSH && ufw enable

## Everyday commands

| To | Run |
| --- | --- |
| Watch the bot | `journalctl -u pve-flywheel -f` |
| Check it is running | `systemctl status pve-flywheel` |
| See past burns | `cat /opt/pve-coin/burns.jsonl` |
| Stop / start | `systemctl stop pve-flywheel` / `systemctl start pve-flywheel` |
| Change settings | `nano /opt/pve-coin/.env`, then `systemctl restart pve-flywheel` |
| Update the bot | upload the new zip, then repeat the last line of step 4 |

It restarts by itself after a crash or reboot. Glance at it every few days: the provider's bill,
your RPC plan, or a pump.fun change can all stop buybacks.
