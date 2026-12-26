# Launch from a phone

1. **Rent a server** in your phone browser: Ubuntu 24.04, 1 GB of memory, from a provider with a
   **web console**. Turn on two-factor login.
2. **Open the console** from the provider's site and log in as root.
3. **Paste these three lines**, one at a time:

       apt update && apt install -y git
       git clone https://github.com/witemoney5-design/pve-coin
       bash pve-coin/deploy/phone.sh

4. When it asks for the metadata link, just press Enter. It is already filled in.
5. Choose **1** to practise with play money. Then choose **2** to launch for real. The bot starts by itself.
6. Choose **7** to back up both wallets in a password manager. **If the server is deleted without a
   backup, the coin's future fees are lost for good.**

You can close the browser; the bot keeps running. To come back, open the console and run the last line of step 3 again.

The wallets are created on the server, so anyone who gets into your provider account can reach them.
Keep only small amounts in them. After launch, you can import the launcher key into a phone wallet
to take back leftover SOL.
